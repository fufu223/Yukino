import { useRef, useState } from "react";
import { BookOpen, Coffee, Heart, Shirt } from "lucide-react";
import { FORMS, REPO_URL, VOICES } from "../data/yukinoData";

interface HeroSectionProps {
  playingFile: string | null;
  onToggleVoice: (file: string) => void;
}

const POD_ACTIONS = [
  { key: "pat", label: "摸头", icon: Heart, voiceIndex: 3 },
  { key: "tea", label: "递红茶", icon: Coffee, voiceIndex: 1 },
  { key: "book", label: "看书", icon: BookOpen, voiceIndex: 2 },
  { key: "dress", label: "换装", icon: Shirt, voiceIndex: -1 },
] as const;

export function HeroSection({ playingFile, onToggleVoice }: HeroSectionProps) {
  const [formIdx, setFormIdx] = useState(0);
  const [podLine, setPodLine] = useState<{ jp: string; cn: string }>({
    jp: `「${VOICES[0].jp}」`,
    cn: VOICES[0].cn,
  });
  const spriteRef = useRef<HTMLDivElement>(null);

  const currentForm = FORMS[formIdx];

  const triggerBounce = () => {
    const el = spriteRef.current;
    if (!el) return;
    el.classList.remove("pet-bounce");
    void el.offsetWidth;
    el.classList.add("pet-bounce");
  };

  const handlePodAction = (key: (typeof POD_ACTIONS)[number]["key"]) => {
    triggerBounce();
    if (key === "dress") {
      const next = (formIdx + 1) % FORMS.length;
      const nextForm = FORMS[next];
      setFormIdx(next);
      setPodLine({
        jp: `「${nextForm.lines[0].jp}」`,
        cn: nextForm.lines[0].cn,
      });
      return;
    }
    const cfg = POD_ACTIONS.find((a) => a.key === key);
    if (!cfg || cfg.voiceIndex < 0) return;
    const voice = VOICES[cfg.voiceIndex];
    setPodLine({ jp: `「${voice.jp}」`, cn: voice.cn });
    onToggleVoice(voice.file);
  };

  return (
    <section
      id="top"
      className="relative flex flex-col items-stretch overflow-hidden bg-[#f2f7fd] pt-[72px] lg:min-h-[860px] lg:h-screen lg:max-h-[920px] lg:flex-row lg:items-end lg:bg-[#cfe5fa] lg:pt-24 lg:pb-10"
    >
      <img
        src="./images/kv-portal-chibasky.jpg"
        width={1408}
        height={768}
        alt="千叶晴空下的奉仕部，雪之下雪乃正在倒红茶，书架上坐着潘先生玩偶"
        className="relative h-[240px] w-full object-cover object-[62%_16%] sm:h-[320px] lg:absolute lg:inset-0 lg:h-full lg:object-[50%_16%]"
      />
      <div
        aria-hidden="true"
        className="hero-scrim pointer-events-none hidden lg:absolute lg:inset-0 lg:block"
      />

      <div className="relative z-[2] mx-auto grid w-full max-w-[1220px] grid-cols-1 items-end gap-6 px-5 pt-6 pb-8 lg:grid-cols-[minmax(0,1.2fr)_340px] lg:gap-8 lg:px-8 lg:py-0">
        <div>
          <div className="mb-4 inline-flex -skew-x-[8deg] items-center bg-[#e04b66] px-3.5 py-1.5 font-mono-code text-[11px] font-medium tracking-[0.12em] text-white">
            <span className="skew-x-[8deg]">YUKINO V2 · DESKTOP COMPANION</span>
          </div>

          <h1 className="font-display hero-text-shadow m-0 text-[32px] font-bold leading-[1.18] text-[#13223d] sm:text-[42px] lg:text-[54px] lg:text-white lg:leading-[1.16] [text-shadow:none] lg:[text-shadow:0_8px_28px_rgba(13,25,48,0.45)]">
            把奉仕部的放学后，
            <br />
            搬进你的桌面。
          </h1>

          <p className="mt-4 mb-6 max-w-[530px] text-[15px] leading-[1.78] text-[#526784] lg:text-[#eef5ff] lg:[text-shadow:0_2px_12px_rgba(13,25,48,0.42)]">
            源自《我的青春恋爱物语果然有问题》的非官方同人桌宠项目。互动体验舱可直接与雪乃互动：摸头、递红茶、一起看书或实时换装，真语音即刻响应。
          </p>

          <div className="flex flex-wrap gap-3">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center rounded-full bg-[#2582dc] px-5 py-3 text-[14px] font-bold text-white shadow-[0_10px_24px_rgba(37,130,220,0.38)] transition-all duration-150 hover:-translate-y-0.5 hover:bg-[#1d6fc2]"
            >
              前往 GitHub 下载源码
            </a>
            <a
              href="#wardrobe"
              className="inline-flex items-center justify-center rounded-full border border-[#13223d]/10 bg-white px-5 py-3 text-[14px] font-bold text-[#13223d] transition-colors hover:bg-[#eaf3fd] lg:border-white"
            >
              浏览十套服装
            </a>
          </div>
        </div>

        {/* Live Interactive Mini Desktop Yukino Pod */}
        <div
          aria-label="迷你桌面雪乃互动体验舱"
          className="rounded-[22px] border border-white/90 bg-white/95 p-4 shadow-[0_22px_54px_rgba(14,29,58,0.22)] lg:shadow-[0_22px_54px_rgba(14,29,58,0.3)]"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2 font-mono-code text-[11px] text-[#526784]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#2582dc]">
              <i className="block h-[7px] w-[7px] rounded-full bg-[#22b07d]" aria-hidden="true" />
              LIVE PET POD
            </span>
            <span id="pod-form-name" className="truncate font-medium text-[#526784]">
              {currentForm.label}
            </span>
          </div>

          <div
            aria-live="polite"
            className="mb-2 rounded-[14px] border border-[#2582dc]/22 bg-[#f0f6fe] px-3.5 py-2.5 text-center"
          >
            <p className="m-0 text-[13.5px] font-semibold leading-snug text-[#13223d]">
              {podLine.jp}
            </p>
            <span className="mt-1 block text-[12px] text-[#526784]">{podLine.cn}</span>
          </div>

          <div
            ref={spriteRef}
            id="pod-sprite"
            role="img"
            aria-label={`雪之下雪乃 ${currentForm.label} 八帧待机动画`}
            className="pet-viewport mx-auto mb-2 w-[158px]"
          >
            <div
              id="pod-strip"
              className="pet-strip"
              style={{ backgroundImage: `url("./images/pet/${currentForm.id}-idle.webp")` }}
            />
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {POD_ACTIONS.map((act) => {
              const Icon = act.icon;
              const isPlaying =
                act.voiceIndex >= 0 && playingFile === VOICES[act.voiceIndex].file;
              return (
                <button
                  key={act.key}
                  type="button"
                  data-pod-act={act.key}
                  onClick={() => handlePodAction(act.key)}
                  className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[12px] font-semibold transition-all duration-150 ${
                    isPlaying
                      ? "border-[#e04b66] bg-[#e04b66] text-white"
                      : "border-[#13223d]/10 bg-[#f2f7fd] text-[#13223d] hover:-translate-y-0.5 hover:border-[#2582dc] hover:bg-[#2582dc] hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{act.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
