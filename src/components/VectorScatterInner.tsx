"use client";

import createPlotlyComponent from "react-plotly.js/factory";
import Plotly from "plotly.js-dist-min";
import type { Data, Layout } from "plotly.js";
import { CHART } from "@/lib/display";
import type { ScatterData } from "@/lib/webTypes";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Plot = createPlotlyComponent(Plotly as any);

export default function VectorScatterInner({ data }: { data: ScatterData }) {
  if (!data?.points?.length) {
    return <p className="text-xs text-muted-foreground">Chunk embeddings unavailable.</p>;
  }

  const traces: Data[] = [];

  // Dashed lines from the query star to each retrieved chunk.
  if (data.query) {
    const lineX: (number | null)[] = [];
    const lineY: (number | null)[] = [];
    for (const p of data.points) {
      lineX.push(data.query.x, p.x, null);
      lineY.push(data.query.y, p.y, null);
    }
    traces.push({
      x: lineX,
      y: lineY,
      mode: "lines",
      line: { dash: "dot", color: "rgba(124,58,237,0.35)", width: 1.2 },
      showlegend: false,
      hoverinfo: "skip",
      type: "scatter",
    });
  }

  // Retrieved chunks.
  traces.push({
    x: data.points.map((p) => p.x),
    y: data.points.map((p) => p.y),
    mode: "markers",
    type: "scatter",
    name: "Retrieved chunk",
    marker: { size: 11, color: CHART.primary, opacity: 0.95, line: { color: "#ffffff", width: 1.5 } },
    text: data.points.map((p) => `<b>${p.document_id}</b><br>${p.text}`),
    hovertemplate: "%{text}<extra></extra>",
  });

  // Query star.
  if (data.query) {
    traces.push({
      x: [data.query.x],
      y: [data.query.y],
      mode: "markers",
      type: "scatter",
      name: "Query ★",
      marker: { size: 18, symbol: "star", color: CHART.primaryDeep, line: { color: "#ffffff", width: 1 } },
      hovertemplate: "Query<extra></extra>",
    });
  }

  const layout: Partial<Layout> = {
    height: 400,
    showlegend: true,
    paper_bgcolor: "rgba(0,0,0,0)",
    plot_bgcolor: "#ffffff",
    font: { color: CHART.text, size: 11 },
    hoverlabel: { bgcolor: "#ffffff", bordercolor: CHART.border, font: { size: 11, color: CHART.text } },
    xaxis: {
      showgrid: false,
      zeroline: false,
      showticklabels: false,
      linecolor: CHART.border,
      title: { text: "PCA component 1", font: { size: 10, color: CHART.muted } },
    },
    yaxis: {
      showgrid: false,
      zeroline: false,
      showticklabels: false,
      linecolor: CHART.border,
      title: { text: "PCA component 2", font: { size: 10, color: CHART.muted } },
    },
    margin: { l: 36, r: 8, t: 12, b: 36 },
    legend: {
      bgcolor: "rgba(255,255,255,0.85)",
      bordercolor: CHART.border,
      borderwidth: 1,
      font: { size: 10, color: CHART.muted },
      itemsizing: "constant",
    },
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white">
      <Plot
        data={traces}
        layout={layout}
        config={{ displayModeBar: false, responsive: true }}
        style={{ width: "100%", height: "400px" }}
        useResizeHandler
      />
    </div>
  );
}
