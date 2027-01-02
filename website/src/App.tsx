import { useCallback, useEffect, useRef, useState } from "react";
import { BentoPortalSection } from "./components/BentoPortalSection";
import { Footer } from "./components/Footer";
import { GitHubFacadeSection } from "./components/GitHubFacadeSection";
import { GlassNav } from "./components/GlassNav";
import { HeroSection } from "./components/HeroSection";
import { Toast, type ToastState } from "./components/Toast";
import { WardrobeDockSection } from "./components/WardrobeDockSection";
import { useAudioPlayer } from "./hooks/useAudioPlayer";

export function App() {
  const [toast, setToast] = useState<ToastState>({
    message: "",
    kind: "info",
    visible: false,
  });
  const timerRef = useRef<number>(0);

  const showToast = useCallback(
    (message: string, kind: ToastState["kind"] = "info") => {
      setToast({ message, kind, visible: true });
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setToast((prev) => ({ ...prev, visible: false }));
      }, 2400);
    },
    [],
  );

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const { playingFile, togglePlay } = useAudioPlayer(showToast);

  return (
    <div className="min-h-screen bg-[#f2f7fd] text-[#13223d]">
      <GlassNav />
      <main>
        <HeroSection playingFile={playingFile} onToggleVoice={togglePlay} />
        <BentoPortalSection playingFile={playingFile} onToggleVoice={togglePlay} />
        <WardrobeDockSection />
        <GitHubFacadeSection onToast={showToast} />
      </main>
      <Footer />
      <Toast toast={toast} />
    </div>
  );
}
