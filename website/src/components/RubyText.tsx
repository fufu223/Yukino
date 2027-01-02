import type { RubySegment } from "../data/yukinoData";

interface RubyTextProps {
  segments: RubySegment[];
  plainText: string;
  showRuby: boolean;
}

export function RubyText({ segments, plainText, showRuby }: RubyTextProps) {
  if (!showRuby) {
    return <>{plainText}</>;
  }
  return (
    <>
      {segments.map((seg, idx) =>
        seg.reading ? (
          <ruby key={`${seg.base}-${idx}`}>
            {seg.base}
            <rt>{seg.reading}</rt>
          </ruby>
        ) : (
          <span key={`${seg.base}-${idx}`}>{seg.base}</span>
        ),
      )}
    </>
  );
}
