"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Lightbulb, Sparkles } from "lucide-react";
import { MethodFeature } from "@/components/rag/MethodFeature";
import ComparisonPanel, { type PartialAnswers } from "@/components/ComparisonPanel";
import type { StageState } from "@/components/RunProgress";
import { featuredQuestions, methods } from "@/data/rag-comparison";
import type { ComparisonResult, ScatterData, Subgraph } from "@/lib/webTypes";

const EMPTY_STAGES: StageState = { vector: "pending", graph: "pending", hybrid: "pending", judge: "pending" };

function smoothScrollTo(element: HTMLElement, duration = 900) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    element.scrollIntoView();
    return;
  }
  const start = window.scrollY;
  const target = start + element.getBoundingClientRect().top - 32;
  const startTime = performance.now();
  const step = (now: number) => {
    const t = Math.min((now - startTime) / duration, 1);
    const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    window.scrollTo(0, start + (target - start) * eased);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export default function Home() {
  const [ready, setReady] = useState(true);
  const [missing, setMissing] = useState<string[]>([]);
  const [question, setQuestion] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState<StageState>(EMPTY_STAGES);
  const [answers, setAnswers] = useState<PartialAnswers>({});
  const [scatter, setScatter] = useState<ScatterData | null>(null);
  const [subgraph, setSubgraph] = useState<Subgraph | null>(null);
  const [result, setResult] = useState<ComparisonResult | null>(null);
  const [error, setError] = useState("");
  const [showIndicator, setShowIndicator] = useState(false);

  const resultsRef = useRef<HTMLDivElement>(null);
  const questionsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    fetch("/api/questions")
      .then((r) => r.json())
      .then((d) => {
        setReady(Boolean(d.ready));
        setMissing(d.missing ?? []);
      })
      .catch(() => {});
  }, []);

  const scrollToResults = useCallback(() => {
    requestAnimationFrame(() => {
      if (resultsRef.current) smoothScrollTo(resultsRef.current);
    });
  }, []);

  const run = useCallback(
    async (q: string, id: string | null) => {
      const trimmed = q.trim();
      if (!trimmed || running || !ready) return;

      setSelectedId(id);
      setQuestion(trimmed);
      setRunning(true);
      setError("");
      setResult(null);
      setAnswers({});
      setScatter(null);
      setSubgraph(null);
      setStages(EMPTY_STAGES);
      scrollToResults();

      try {
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: trimmed }),
        });
        if (!res.body) throw new Error("No response stream.");

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            const evt = JSON.parse(line);
            if (evt.type === "stage") {
              setStages((s) => ({ ...s, [evt.stage]: evt.status }));
            } else if (evt.type === "answer") {
              setAnswers((a) => ({ ...a, [evt.method]: String(evt.answer ?? "") }));
            } else if (evt.type === "evidence") {
              setScatter((evt.scatter as ScatterData) ?? null);
              setSubgraph((evt.subgraph as Subgraph) ?? null);
            } else if (evt.type === "result") {
              setResult(evt.result as ComparisonResult);
            } else if (evt.type === "error") {
              setError(String(evt.error));
            }
          }
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setRunning(false);
      }
    },
    [ready, running, scrollToResults],
  );

  const handleReset = useCallback(() => {
    if (questionsRef.current) smoothScrollTo(questionsRef.current, 800);
  }, []);

  const showPanel = running || Boolean(result) || Boolean(error);

  useEffect(() => {
    const node = resultsRef.current;
    if (!showPanel || !node) {
      setShowIndicator(false);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setShowIndicator(!entry?.isIntersecting), {
      threshold: 0.08,
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [showPanel]);

  return (
    <main className="min-h-screen bg-background">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-20 px-6 py-16 md:px-10 md:py-24">
        <section className="flex flex-col gap-20">
          <header className="flex flex-col gap-6">
            <span className="inline-flex w-fit items-center gap-2 rounded-full bg-secondary px-4 py-1.5 text-xs font-semibold tracking-[0.16em] text-primary uppercase">
              <Sparkles size={14} />
              Retrieval Playground
            </span>
            <h1 className="max-w-4xl text-4xl leading-[1.08] font-bold tracking-tight text-foreground md:text-6xl">
              RAG Method Comparison
            </h1>
            <p className="max-w-3xl text-base leading-relaxed text-muted-foreground md:text-lg">
              Compare how different retrieval methods answer the same question over a Game of Thrones
              knowledge base, and identify which approach provides the most accurate and reliable
              response.
            </p>
          </header>

          <section className="flex flex-col gap-8">
            <header className="flex flex-col gap-1.5">
              <h2 className="text-xl font-semibold text-foreground md:text-2xl">
                Understanding the Retrieval Methods
              </h2>
              <p className="text-sm text-muted-foreground">
                Each method uses a different approach to retrieve information.
              </p>
            </header>
            <div className="grid gap-10 lg:grid-cols-3">
              {methods.map((m, idx) => (
                <div
                  key={m.key}
                  className={idx < methods.length - 1 ? "lg:border-r lg:border-border/30 lg:pr-10" : ""}
                >
                  <MethodFeature method={m} />
                </div>
              ))}
            </div>
          </section>

          <section ref={questionsRef} className="flex scroll-mt-16 flex-col gap-8">
            <header className="flex flex-col gap-1.5">
              <h2 className="text-xl font-semibold text-foreground md:text-2xl">
                Select One of the Questions
              </h2>
              <p className="text-sm text-muted-foreground">
                Choose a question below to compare how each method responds — live.
              </p>
            </header>

            {!ready && (
              <div className="surface-lavender flex items-start gap-4 p-6">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                  <Lightbulb size={16} />
                </span>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Live mode needs these env vars:{" "}
                  <span className="font-semibold text-destructive">{missing.join(", ")}</span>. Neo4j
                  must also be running with the graph imported.
                </p>
              </div>
            )}

            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {featuredQuestions.map((c) => {
                const isSelected = c.id === selectedId;
                return (
                  <article
                    key={c.id}
                    className={`flex flex-col gap-4 rounded-2xl border p-5 transition-colors duration-200 ease-out ${
                      isSelected
                        ? "border-primary bg-primary-deep"
                        : "border-[#E9E0FF] bg-white hover:border-primary/50 hover:bg-[#F5F0FF]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${
                          isSelected ? "bg-primary-foreground text-primary" : "bg-primary/10 text-primary"
                        }`}
                      >
                        {c.number}
                      </span>
                    </div>
                    <p
                      className={`min-h-[4rem] text-[13px] leading-snug font-medium ${
                        isSelected ? "text-primary-foreground" : "text-foreground/85"
                      }`}
                    >
                      {c.question}
                    </p>
                    <button
                      type="button"
                      onClick={() => run(c.question, c.id)}
                      disabled={!ready || running}
                      className={`mt-auto inline-flex w-full items-center justify-center gap-2 rounded-full border px-3 py-2 text-[11px] font-semibold whitespace-nowrap transition-colors duration-200 ease-out disabled:cursor-not-allowed disabled:opacity-50 ${
                        isSelected
                          ? "border-background bg-background text-primary hover:bg-secondary"
                          : "border-primary bg-transparent text-primary hover:bg-[#F5F0FF] active:bg-primary active:text-primary-foreground"
                      }`}
                    >
                      {running && isSelected ? "Running…" : "Run Comparison"}
                      {!(running && isSelected) && <ArrowRight size={15} />}
                    </button>
                  </article>
                );
              })}
            </div>
          </section>
        </section>

        <div ref={resultsRef} className="scroll-mt-8">
          {showPanel ? (
            <ComparisonPanel
              result={result}
              question={question}
              answers={answers}
              scatter={scatter}
              subgraph={subgraph}
              stages={stages}
              error={error}
              onReset={handleReset}
            />
          ) : (
            <section className="surface-lavender flex items-center gap-4 p-8">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Lightbulb size={18} />
              </span>
              <p className="text-[15px] text-muted-foreground">
                Different methods, different strengths. Run a comparison above to see score cards,
                visual evidence, and the verdict.
              </p>
            </section>
          )}
        </div>
      </div>

      {showIndicator && (
        <button
          type="button"
          aria-label="Scroll to comparison results"
          onClick={scrollToResults}
          className="gradient-purple animate-float fixed top-1/2 right-8 z-50 flex h-14 w-14 -translate-y-1/2 items-center justify-center rounded-full text-primary-foreground shadow-[var(--shadow-glow)]"
        >
          <ChevronDown size={22} />
        </button>
      )}
    </main>
  );
}
