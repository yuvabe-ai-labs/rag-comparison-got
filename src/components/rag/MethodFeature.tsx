import { MethodIcon } from "./MethodIcon";
import type { MethodInfo } from "@/data/rag-comparison";

export function MethodFeature({
  method,
  variant = "full",
}: {
  method: MethodInfo;
  variant?: "full" | "compact";
}) {
  return (
    <article className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        <MethodIcon method={method.key} size={48} />
        <div className="flex flex-col gap-0.5">
          <h3 className="text-lg font-semibold text-primary">{method.name}</h3>
          <p className="text-sm text-muted-foreground">{method.subtitle}</p>
        </div>
      </div>
      <p className="text-[15px] leading-relaxed text-foreground/80">{method.description}</p>
      {variant === "full" && (
        <p className="text-sm leading-relaxed text-muted-foreground">{method.strength}</p>
      )}
    </article>
  );
}
