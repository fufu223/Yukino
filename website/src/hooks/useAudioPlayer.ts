import { useCallback, useEffect, useRef, useState } from "react";

export function useAudioPlayer(onToast: (message: string, kind?: "info" | "error") => void) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingFile, setPlayingFile] = useState<string | null>(null);

  const stop = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
      audioRef.current = null;
    }
    setPlayingFile(null);
  }, []);

  const togglePlay = useCallback(
    (file: string) => {
      if (playingFile === file && audioRef.current && !audioRef.current.paused) {
        stop();
        return;
      }
      stop();

      const audio = new Audio(`./audio/${file}`);
      audioRef.current = audio;
      setPlayingFile(file);

      audio.addEventListener("ended", () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
          setPlayingFile(null);
        }
      });

      audio.addEventListener("error", () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
          setPlayingFile(null);
          onToast("语音文件加载失败，请稍后重试", "error");
        }
      });

      audio.play().catch(() => {
        if (audioRef.current === audio) {
          audioRef.current = null;
          setPlayingFile(null);
          onToast("浏览器限制了播放，请再次点击试听", "info");
        }
      });
    },
    [onToast, playingFile, stop],
  );

  useEffect(() => stop, [stop]);

  return { playingFile, togglePlay, stop };
}
