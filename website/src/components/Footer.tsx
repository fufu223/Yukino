import { REPO_URL } from "../data/yukinoData";

export function Footer() {
  return (
    <footer className="px-5 py-8 text-center text-[12px] leading-relaxed text-[#526784]">
      <div className="mx-auto max-w-[1220px]">
        非官方同人开源企划，与《我的青春恋爱物语果然有问题》原作及权利方无关联 ·{" "}
        <a
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-[#2582dc] underline underline-offset-2 hover:text-[#1d6fc2]"
        >
          {REPO_URL}
        </a>
      </div>
    </footer>
  );
}
