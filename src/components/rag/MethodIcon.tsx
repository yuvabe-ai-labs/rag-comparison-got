import { Layers, Network, ScanSearch } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { MethodKey } from "@/data/rag-comparison";

export const methodIcons: Record<MethodKey, LucideIcon> = {
  vector: ScanSearch,
  graph: Network,
  hybrid: Layers,
};

export function MethodIcon({ method, size = 48 }: { method: MethodKey; size?: number }) {
  const Icon = methodIcons[method];
  return (
    <span
      className="gradient-purple inline-flex shrink-0 items-center justify-center rounded-full text-primary-foreground"
      style={{ width: size, height: size }}
    >
      <Icon size={Math.round(size * 0.42)} strokeWidth={1.8} />
    </span>
  );
}
