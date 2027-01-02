import { useRef, useState } from "react";
import { FORMS } from "../data/yukinoData";
import { RubyText } from "./RubyText";

export function WardrobeDockSection() {
  const [formIdx, setFormIdx] = useState(0);
  const [lineIdx, setLineIdx] = useState(0);
  const spriteRef = useRef<HTMLDivElement>(null);

  const form = FORMS[formIdx];
  const line = form.lines[lineIdx % form.lines.length];

  const triggerBounce = () => {
    const el = spriteRef.current;
    if (!el) return;
    el.classList.remove("pet-bounce");
    void el.offsetWidth;
    el.classList.add("pet-bounce");
  };

  const selectForm = (idx: number) => {
    const next = ((idx % FORMS.length) + FORMS.length) % FORMS.length;
    setFormIdx(next);
    setLineIdx(0);
    triggerBounce();
  };

  return (
    <section
      id="wardrobe"
      className="mx-auto max-w-[1220px] px-5 pt-0 pb-16 lg:px-8 lg:pb-[76px]"
    >
      <div className="mb-8">
        <span className="font-mono-code text-[11px] font-semibold tracking-[0.16em] text-[#2582dc]">
          WARDROBE DOCK
        </span>
        <h2 className="font-display mt-1.5 mb-0 text-[28px] font-bold text-[#13223d] lg:text-[38px]">
          十套服装 · 实时换装展示台
        </h2>
      </div>

      <div className="rounded-[24px] border border-[#13223d]/10 bg-white p-5 shadow-[0_14px_36px_rgba(19,34,61,0.06)] lg:p-7">
        {/* Spotlight Stage */}
        <div className="mb-5 grid grid-cols-1 items-center gap-6 rounded-[18px] bg-gradient-to-br from-[#eaf3fd] to-[#f9fcff] p-5 md:grid-cols-[260px_minmax(0,1fr)] md:gap-8 md:px-8 md:py-6">
          <div
            ref={spriteRef}
            role="img"
            aria-label={`雪之下雪乃 ${form.label} 八帧待机动画`}
            className="pet-viewport mx-auto w-[210px] md:w-[230px]"
          >
            <div
              id="wardrobe-strip"
              className="pet-strip"
              style={{ backgroundImage: `url("./images/pet/${form.id}-idle.webp")` }}
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                id="wardrobe-index"
                className="font-mono-code inline-block rounded-full bg-[#2582dc] px-2.5 py-1 text-[11px] font-medium text-white"
              >
                {String(formIdx + 1).padStart(2, "0")} / 10
              </span>
              <span className="font-mono-code inline-block rounded-full border border-[#13223d]/10 bg-white px-2.5 py-1 text-[11px] font-medium text-[#526784]">
                {form.snow ? "WINTER · 冬" : "LIGHT · 轻装"}
              </span>
            </div>

            <h3
              id="wardrobe-label"
              className="font-display mt-2.5 mb-1.5 text-[26px] font-bold text-[#13223d] lg:text-[28px]"
            >
              {form.label}
            </h3>
            <p className="m-0 mb-4 text-[14px] text-[#526784]">{form.description}</p>

            <div className="mb-4 rounded-[14px] border-l-4 border-[#e04b66] bg-white px-4.5 py-3.5 shadow-[0_2px_10px_rgba(19,34,61,0.04)]">
              <p className="m-0 text-[16px] font-semibold leading-[1.8] text-[#13223d]">
                「<RubyText segments={line.ruby} plainText={line.jp} showRuby />」
              </p>
              <span className="mt-1 block text-[13px] text-[#526784]">{line.cn}</span>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => selectForm(formIdx + 1)}
                className="inline-flex items-center justify-center rounded-full bg-[#2582dc] px-5 py-2.5 text-[14px] font-bold text-white shadow-[0_8px_20px_rgba(37,130,220,0.3)] transition-all duration-150 hover:-translate-y-0.5 hover:bg-[#1d6fc2]"
              >
                下一套服装
              </button>
              <button
                type="button"
                onClick={() => setLineIdx((v) => (v + 1) % form.lines.length)}
                className="inline-flex items-center justify-center rounded-full border border-[#13223d]/10 bg-white px-5 py-2.5 text-[14px] font-bold text-[#13223d] transition-colors hover:bg-[#eaf3fd]"
              >
                换一句台词
              </button>
            </div>
          </div>
        </div>

        {/* 10-form Horizontal Dock */}
        <div
          role="group"
          aria-label="十套服装横向切换 Dock"
          className="grid grid-cols-2 gap-2 sm:grid-cols-5 lg:grid-cols-10"
        >
          {FORMS.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              data-wardrobe-btn={item.id}
              aria-pressed={idx === formIdx}
              aria-label={`${item.label}：${item.description}`}
              onClick={() => selectForm(idx)}
              className={`flex flex-col items-center gap-1 rounded-[14px] border-2 px-1 py-2 transition-all duration-150 ${
                idx === formIdx
                  ? "border-[#2582dc] bg-[#eaf3fd]"
                  : "border-transparent bg-[#f2f7fd] hover:-translate-y-0.5 hover:border-[#2582dc]/40"
              }`}
            >
              <img
                src={`./images/pet/${item.id}.webp`}
                width={192}
                height={208}
                alt=""
                className="aspect-[384/416] w-full object-contain"
              />
              <span className="text-center text-[10.5px] font-semibold leading-tight text-[#13223d]">
                {item.short}
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
