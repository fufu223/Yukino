import { useEffect, useRef, useState } from "react";
import { Menu, X } from "lucide-react";

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65S8.93 17.38 9 18v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  );
}
import { REPO_URL } from "../data/yukinoData";

const NAV_ITEMS = [
  { id: "portal", label: "功能情报" },
  { id: "wardrobe", label: "十套衣橱" },
  { id: "github", label: "快速开始" },
];

export function GlassNav() {
  const [activeId, setActiveId] = useState<string>("");
  const [menuOpen, setMenuOpen] = useState(false);
  const navWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sections = NAV_ITEMS.map((item) => document.getElementById(item.id)).filter(
      (el): el is HTMLElement => Boolean(el),
    );
    if (!sections.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-25% 0px -55% 0px", threshold: [0.1, 0.35, 0.6] },
    );

    sections.forEach((sec) => observer.observe(sec));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (navWrapRef.current && !navWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [menuOpen]);

  return (
    <div
      ref={navWrapRef}
      className="pointer-events-none fixed inset-x-0 top-4 z-[130] flex flex-col items-center px-4"
    >
      <nav
        aria-label="主导航"
        className="glass-nav pointer-events-auto flex max-w-full items-center gap-3 rounded-full py-2 pl-3 pr-2 md:gap-5 md:pl-3.5 md:pr-2.5"
      >
        <a
          href="#top"
          onClick={() => setMenuOpen(false)}
          className="flex items-center gap-2 whitespace-nowrap text-[15px] font-extrabold text-[#13223d]"
        >
          <img
            src="./images/icon.png"
            width={30}
            height={30}
            alt="Yukino 头像"
            className="h-[30px] w-[30px] rounded-full object-cover"
          />
          <span>Yukino v2</span>
        </a>

        <div className="hidden items-center gap-5 text-[13px] font-semibold md:flex">
          {NAV_ITEMS.map((item) => {
            const active = activeId === item.id;
            return (
              <a
                key={item.id}
                href={`#${item.id}`}
                className={`transition-colors ${
                  active
                    ? "text-[#2582dc]"
                    : "text-[#526784] hover:text-[#2582dc]"
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#13223d] px-3.5 py-2 text-[12px] font-bold text-white transition-colors hover:bg-[#2582dc] md:px-4"
          >
            <GitHubIcon className="h-3.5 w-3.5" />
            <span>GitHub 仓库</span>
          </a>

          <button
            type="button"
            aria-label={menuOpen ? "关闭导航菜单" : "打开导航菜单"}
            aria-expanded={menuOpen}
            aria-controls="mobile-nav-drawer"
            onClick={() => setMenuOpen((v) => !v)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#13223d]/10 bg-white/80 text-[#13223d] transition-colors hover:bg-[#eaf3fd] md:hidden"
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </nav>

      {menuOpen && (
        <div
          id="mobile-nav-drawer"
          className="glass-nav pointer-events-auto mt-2 flex w-full max-w-[320px] flex-col gap-1 rounded-2xl p-2 md:hidden"
        >
          {NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              onClick={() => setMenuOpen(false)}
              className={`rounded-xl px-4 py-2.5 text-[14px] font-semibold transition-colors ${
                activeId === item.id
                  ? "bg-[#eaf3fd] text-[#2582dc]"
                  : "text-[#13223d] hover:bg-[#f2f7fd]"
              }`}
            >
              {item.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
