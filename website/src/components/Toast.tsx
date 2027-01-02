import { AlertCircle, CheckCircle2, Info } from "lucide-react";

export interface ToastState {
  message: string;
  kind: "success" | "info" | "error";
  visible: boolean;
}

export function Toast({ toast }: { toast: ToastState }) {
  const Icon =
    toast.kind === "success"
      ? CheckCircle2
      : toast.kind === "error"
        ? AlertCircle
        : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed top-20 left-1/2 z-[200] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-[#13223d] px-4 py-2.5 text-[13px] font-medium text-white shadow-[0_14px_34px_rgba(10,18,35,0.28)] transition-all duration-200 ${
        toast.visible
          ? "translate-y-0 opacity-100"
          : "pointer-events-none -translate-y-3 opacity-0"
      }`}
    >
      <Icon
        className={`h-4 w-4 shrink-0 ${
          toast.kind === "success"
            ? "text-[#22b07d]"
            : toast.kind === "error"
              ? "text-[#e04b66]"
              : "text-[#6fb3f2]"
        }`}
      />
      <span>{toast.message}</span>
    </div>
  );
}
