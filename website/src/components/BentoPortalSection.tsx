import { useEffect, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { APP_SHOTS, SURVIVAL_FEATURES, VOICES } from "../data/yukinoData";
import { AudioWave } from "./AudioWave";
import { RubyText } from "./RubyText";

type BubbleMode = "jp" | "ruby" | "both";

interface BentoPortalSectionProps {
  playingFile: string | null;
  onToggleVoice: (file: string) => void;
}

export function BentoPortalSection({
  playingFile,
  onToggleVoice,
}: BentoPortalSectionProps) {
  const [bubbleMode, setBubbleMode] = useState<BubbleMode>("ruby");
  const [selectedVoiceIdx, setSelectedVoiceIdx] = useState(1); // tea_1.wav default
  const [shotIdx, setShotIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const zoomBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const activeVoice = VOICES[selectedVoiceIdx];
  const activeShot = APP_SHOTS[shotIdx];

  useEffect(() => {
    if (!lightboxOpen) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxOpen(false);
        zoomBtnRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = idx;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % APP_SHOTS.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + APP_SHOTS.length) % APP_SHOTS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = APP_SHOTS.length - 1;
    else return;
    e.preventDefault();
    setShotIdx(nextIdx);
    tabRefs.current[nextIdx]?.focus();
  };

  return (
    <section id="portal" className="mx-auto max-w-[1220px] px-5 py-16 lg:px-8 lg:py-[76px]">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="font-mono-code text-[11px] font-semibold tracking-[0.16em] text-[#2582dc]">
            ANIME BENTO PORTAL
          </span>
          <h2 className="font-display mt-1.5 mb-0 text-[25px] font-bold text-[#13223d] sm:text-[28px] lg:text-[38px]">
            关于 Yukino v2 的全部情报
          </h2>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Card 1: Voice Jukebox (span 7) */}
        <article className="rounded-[20px] border border-[#13223d]/10 bg-white p-6 shadow-[0_10px_28px_rgba(19,34,61,0.05)] lg:col-span-7">
          <h3 className="m-0 mb-2 text-[19px] font-bold text-[#13223d]">预录音声点播台</h3>
          <p className="m-0 mb-4 text-[13px] leading-[1.65] text-[#526784]">
            6 条源自仓库{" "}
            <code className="font-mono-code rounded bg-[#f2f7fd] px-1.5 py-0.5 text-[12px] text-[#13223d]">
              Yukino/Assets/Voice
            </code>{" "}
            的真实雪乃语音，点击即播并联动右侧气泡展示。
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {VOICES.map((voice, idx) => {
              const isPlaying = playingFile === voice.file;
              return (
                <button
                  key={voice.file}
                  type="button"
                  data-voice-file={voice.file}
                  onClick={() => {
                    setSelectedVoiceIdx(idx);
                    onToggleVoice(voice.file);
                  }}
                  className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                    isPlaying
                      ? "is-playing border-[#e04b66] bg-[#e04b66] text-white"
                      : selectedVoiceIdx === idx
                        ? "border-[#2582dc]/50 bg-[#eaf3fd] text-[#13223d]"
                        : "border-[#13223d]/10 bg-[#f2f7fd] text-[#13223d] hover:border-[#2582dc]"
                  }`}
                >
                  <AudioWave />
                  <div className="min-w-0 flex-1">
                    <strong className="block truncate text-[13px]">{voice.label}</strong>
                    <span
                      className={`mt-0.5 block truncate text-[11px] ${
                        isPlaying ? "text-white/90" : "text-[#526784]"
                      }`}
                    >
                      {voice.cn}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </article>

        {/* Card 2: 3-state Adaptive Speech Bubble (span 5) */}
        <article className="rounded-[20px] border border-[#13223d]/10 bg-white p-6 shadow-[0_10px_28px_rgba(19,34,61,0.05)] lg:col-span-5">
          <h3 className="m-0 mb-2 text-[19px] font-bold text-[#13223d]">三态自适应气泡</h3>
          <p className="m-0 mb-4 text-[13px] leading-[1.65] text-[#526784]">
            纯日语、平假名振假名、日中对照一键切换，学习日语与沉浸陪伴兼得。
          </p>
          <div
            role="group"
            aria-label="气泡模式切换"
            className="mb-3.5 inline-flex gap-1 rounded-full bg-[#f2f7fd] p-1"
          >
            {(
              [
                { key: "jp", label: "纯日语" },
                { key: "ruby", label: "振假名" },
                { key: "both", label: "日中对照" },
              ] as const
            ).map((mode) => (
              <button
                key={mode.key}
                type="button"
                data-ruby-mode={mode.key}
                aria-pressed={bubbleMode === mode.key}
                onClick={() => setBubbleMode(mode.key)}
                className={`rounded-full px-3 py-1 text-[12px] font-semibold transition-colors ${
                  bubbleMode === mode.key
                    ? "bg-[#2582dc] text-white"
                    : "text-[#526784] hover:text-[#13223d]"
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
          <div className="rounded-2xl border border-[#2582dc]/20 bg-[#f0f6fe] p-4.5">
            <p
              id="demo-bubble-jp"
              className="m-0 text-[19px] font-semibold leading-[1.85] text-[#13223d]"
            >
              <RubyText
                segments={activeVoice.ruby}
                plainText={activeVoice.jp}
                showRuby={bubbleMode !== "jp"}
              />
            </p>
            {bubbleMode === "both" && (
              <span
                id="demo-bubble-cn"
                className="mt-1.5 block text-[13px] text-[#526784]"
              >
                {activeVoice.cn}
              </span>
            )}
          </div>
        </article>

        {/* Card 3: Real App Screenshots + Lightbox (span 6) */}
        <article className="rounded-[20px] border border-[#13223d]/10 bg-white p-6 shadow-[0_10px_28px_rgba(19,34,61,0.05)] lg:col-span-6">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="m-0 text-[19px] font-bold text-[#13223d]">实机界面预览</h3>
            <button
              ref={zoomBtnRef}
              type="button"
              onClick={() => setLightboxOpen(true)}
              aria-label="放大查看当前实机截图"
              className="inline-flex items-center gap-1 rounded-full border border-[#13223d]/10 bg-[#f2f7fd] px-2.5 py-1 text-[11px] font-semibold text-[#526784] transition-colors hover:border-[#2582dc] hover:text-[#2582dc]"
            >
              <Maximize2 className="h-3 w-3" />
              放大
            </button>
          </div>
          <p className="m-0 mb-3 text-[13px] leading-[1.65] text-[#526784]">
            四窗口分离，面板按需懒加载，平时只留干净的雪乃在桌角。
          </p>
          <div
            role="tablist"
            aria-label="实机界面截图切换"
            className="mb-3 flex flex-wrap gap-1.5"
          >
            {APP_SHOTS.map((shot, idx) => (
              <button
                key={shot.key}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                data-shot-tab={shot.key}
                aria-selected={shotIdx === idx}
                tabIndex={shotIdx === idx ? 0 : -1}
                onClick={() => setShotIdx(idx)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                  shotIdx === idx
                    ? "bg-[#13223d] text-white"
                    : "bg-[#f2f7fd] text-[#526784] hover:text-[#13223d]"
                }`}
              >
                {shot.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            className="block w-full overflow-hidden rounded-xl border border-[#13223d]/10 bg-[#f4f8fd] transition-opacity hover:opacity-95"
            aria-label={`点击放大：${activeShot.alt}`}
          >
            <img
              id="app-shot-img"
              src={activeShot.src}
              width={1024}
              height={720}
              alt={activeShot.alt}
              className="aspect-[16/10] w-full object-contain"
            />
          </button>
          <p className="mt-2.5 mb-0 text-[12px] text-[#526784]">{activeShot.caption}</p>
        </article>

        {/* Card 4: Desktop Survival Tech (span 6) */}
        <article className="rounded-[20px] border border-[#13223d]/10 bg-white p-6 shadow-[0_10px_28px_rgba(19,34,61,0.05)] lg:col-span-6">
          <h3 className="m-0 mb-2 text-[19px] font-bold text-[#13223d]">桌面生存黑科技</h3>
          <p className="m-0 mb-4 text-[13px] leading-[1.65] text-[#526784]">
            为长时间后台常驻而生，安静、省资源、不抢键盘焦点。
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {SURVIVAL_FEATURES.map((feat) => (
              <div
                key={feat.title}
                className="rounded-[14px] border border-[#13223d]/10 bg-[#f2f7fd] p-3.5"
              >
                <strong className="mb-1 block text-[14px] text-[#13223d]">
                  {feat.title}
                </strong>
                <span className="block text-[12px] leading-[1.6] text-[#526784]">
                  {feat.description}
                </span>
              </div>
            ))}
          </div>
        </article>
      </div>

      {/* Lightbox Modal */}
      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeShot.alt}
          onClick={() => {
            setLightboxOpen(false);
            zoomBtnRef.current?.focus();
          }}
          className="fixed inset-0 z-[220] flex items-center justify-center bg-[#0a1426]/82 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] w-full max-w-[1060px] overflow-auto rounded-2xl bg-white p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-4">
              <strong className="text-[14px] text-[#13223d]">
                {activeShot.label} — {activeShot.caption}
              </strong>
              <button
                ref={closeBtnRef}
                type="button"
                aria-label="关闭大图预览"
                onClick={() => {
                  setLightboxOpen(false);
                  zoomBtnRef.current?.focus();
                }}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#13223d]/10 bg-[#f2f7fd] text-[#13223d] hover:bg-[#eaf3fd]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={activeShot.src}
              alt={activeShot.alt}
              className="mx-auto max-h-[75vh] w-auto rounded-xl border border-[#13223d]/10 bg-[#f4f8fd] object-contain"
            />
          </div>
        </div>
      )}
    </section>
  );
}
