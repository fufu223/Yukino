import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { COMMAND_TABS, DOCS_URL, REPO_URL, STACK_PILLS } from "../data/yukinoData";

interface GitHubFacadeSectionProps {
  onToast: (message: string, kind?: "success" | "info" | "error") => void;
}

function legacyCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

export function GitHubFacadeSection({ onToast }: GitHubFacadeSectionProps) {
  const [tabIdx, setTabIdx] = useState(0);
  const [copied, setCopied] = useState(false);

  const activeTab = COMMAND_TABS[tabIdx];

  const handleCopy = async () => {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(activeTab.copyText);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) ok = legacyCopy(activeTab.copyText);

    if (ok) {
      setCopied(true);
      onToast(`已复制「${activeTab.label}」命令到剪贴板`, "success");
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      onToast("复制失败，请手动选中命令复制", "error");
    }
  };

  return (
    <section
      id="github"
      className="mx-auto max-w-[1220px] px-5 pt-0 pb-16 lg:px-8 lg:pb-[76px]"
    >
      <div className="grid grid-cols-1 items-center gap-8 rounded-[26px] bg-[#13223d] p-6 text-[#edf4ff] sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:p-9">
        <div>
          <h2 className="font-display m-0 mb-3 text-[24px] font-bold leading-snug text-white sm:text-[28px]">
            开源于 GitHub，带她回到你的桌面
          </h2>
          <p className="m-0 mb-4.5 text-[14px] leading-[1.75] text-[#c0d2eb]">
            支持 Windows 10 / 11 x64，与旧版 .NET 8 WPF 工程共享 SQLite 聊天库、DPAPI 加密配置与形态语音缓存。欢迎 Star 与 PR。
          </p>

          <div className="mb-5.5 flex flex-wrap gap-2">
            {STACK_PILLS.map((pill) => (
              <span
                key={pill}
                className="font-mono-code rounded-full bg-white/10 px-3 py-1 text-[12px] text-[#dce9ff]"
              >
                {pill}
              </span>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center rounded-full bg-[#2582dc] px-5 py-3 text-[14px] font-bold text-white shadow-[0_10px_24px_rgba(37,130,220,0.35)] transition-all duration-150 hover:-translate-y-0.5 hover:bg-[#1d6fc2]"
            >
              访问 fufu223/Yukino
            </a>
            <a
              href={DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-4 py-2.5 text-[13px] font-semibold text-[#dce9ff] transition-colors hover:border-white/50 hover:text-white"
            >
              <span>阅读完整文档</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-white/12 bg-[#0a1426]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-white/5 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="命令类别">
              {COMMAND_TABS.map((tab, idx) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  data-cmd-tab={tab.key}
                  aria-selected={idx === tabIdx}
                  onClick={() => {
                    setTabIdx(idx);
                    setCopied(false);
                  }}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    idx === tabIdx
                      ? "bg-[#2582dc] text-white"
                      : "text-[#9ab3d8] hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              id="copy-cmd-btn"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-md bg-white/12 px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-[#2582dc]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? "已复制" : "复制命令"}</span>
            </button>
          </div>

          <div className="px-4 pt-2.5 font-mono-code text-[10.5px] tracking-[0.06em] text-[#7ea0cb]">
            {activeTab.shellLabel}
          </div>
          <pre className="cmd-pre pt-2">
            <code>
              {activeTab.commands.map((line, idx) => (
                <span key={idx} className="block">
                  {line.comment && (
                    <span className="comment block">{line.comment}</span>
                  )}
                  <span className="prompt">$</span>
                  {line.text}
                </span>
              ))}
            </code>
          </pre>
        </div>
      </div>
    </section>
  );
}
