import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { DEMO_SOURCE, DEMO_YOUTUBE_ID, DEMO_YOUTUBE_URL } from "../config.js";

const VIDEO_URL = "/demo/waymark-demo.mp4";
const POSTER = "/demo/waymark-demo-poster.jpg";

/* ---------------------------------------------------------------- local MP4
   Some hosts and CDNs do not answer HTTP Range requests for MP4 files, and then browsers cannot seek: every jump
   restarts the video. We download the file once (with progress) and play it from a blob: URL, which is always
   seekable, so chapters and the scrubber work everywhere. */
const LocalPlayer = forwardRef(function LocalPlayer({ onTime }, ref) {
  const vid = useRef(null);
  const job = useRef(null);
  const blobUrl = useRef("");
  const [phase, setPhase] = useState("idle"); // idle | loading | ready | error
  const [pct, setPct] = useState(0);

  const load = useCallback(() => {
    if (job.current) return job.current;
    job.current = (async () => {
      setPhase("loading"); setPct(0);
      const res = await fetch(VIDEO_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get("content-length")) || 12_700_000;
      const chunks = []; let got = 0;
      if (res.body?.getReader) {
        const reader = res.body.getReader();
        for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; setPct(Math.min(99, Math.round((got / total) * 100))); }
      } else chunks.push(new Uint8Array(await res.arrayBuffer()));
      blobUrl.current = URL.createObjectURL(new Blob(chunks, { type: res.headers.get("content-type") || "video/mp4" }));
      const v = vid.current;
      await new Promise((resolve, reject) => {
        v.addEventListener("loadedmetadata", resolve, { once: true });
        v.addEventListener("error", () => reject(new Error("Your browser could not decode the video")), { once: true });
        v.src = blobUrl.current;
      });
      setPhase("ready");
    })().catch((e) => { job.current = null; setPhase("error"); throw e; });
    return job.current;
  }, []);

  useEffect(() => () => { if (blobUrl.current) URL.revokeObjectURL(blobUrl.current); }, []);

  useImperativeHandle(ref, () => ({
    async seek(t) { try { await load(); vid.current.currentTime = t; await vid.current.play(); } catch { /* shown via phase */ } },
  }));

  const start = () => load().then(() => vid.current.play()).catch(() => {});

  return (
    <div className="videoframe">
      <video ref={vid} controls={phase === "ready"} playsInline poster={POSTER} preload="none" onTimeUpdate={(e) => onTime?.(e.currentTarget.currentTime)} data-testid="demo-video" data-phase={phase} />
      {phase !== "ready" && (
        <div className="vid-overlay">
          {phase === "loading" ? (
            <div className="vid-loading"><div className="vid-bar"><i style={{ width: `${pct}%` }} /></div><span>Loading the demo… {pct}%</span></div>
          ) : (
            <button className="vid-play" onClick={start} aria-label="Play the demo video" data-testid="demo-play"><svg width="30" height="30" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></button>
          )}
          {phase === "error" && <div className="vid-err">The video could not be loaded here.{DEMO_YOUTUBE_URL && <> <a href={DEMO_YOUTUBE_URL} target="_blank" rel="noreferrer">Watch it on YouTube ↗</a></>}</div>}
          {phase === "idle" && <div className="vid-note">About 12 MB. Loaded when you press play.</div>}
        </div>
      )}
    </div>
  );
});

/* ---------------------------------------------------------------- YouTube embed (DEMO_SOURCE = "youtube") */
let ytApi;
const loadYT = () => (ytApi ??= new Promise((resolve, reject) => {
  if (window.YT?.Player) return resolve(window.YT);
  const prev = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
  const s = document.createElement("script");
  s.src = "https://www.youtube.com/iframe_api"; s.async = true; s.onerror = () => { ytApi = undefined; reject(new Error("YouTube API blocked")); };
  document.head.appendChild(s);
  setTimeout(() => !window.YT?.Player && reject(new Error("YouTube API timeout")), 10000);
}));

const YouTubePlayer = forwardRef(function YouTubePlayer({ onTime }, ref) {
  const holder = useRef(null);
  const player = useRef(null);
  const [failed, setFailed] = useState(false);
  useImperativeHandle(ref, () => ({ seek(t) { player.current?.seekTo?.(t, true); player.current?.playVideo?.(); } }));
  useEffect(() => {
    let dead = false, timer;
    loadYT().then((YT) => {
      if (dead || !holder.current) return;
      player.current = new YT.Player(holder.current, {
        videoId: DEMO_YOUTUBE_ID, width: "100%", height: "100%", playerVars: { rel: 0, modestbranding: 1, playsinline: 1 },
        events: { onReady: () => { timer = setInterval(() => { const t = player.current?.getCurrentTime?.(); if (typeof t === "number") onTime?.(t); }, 500); } },
      });
    }).catch(() => setFailed(true));
    return () => { dead = true; clearInterval(timer); try { player.current?.destroy?.(); } catch { /* ignore */ } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="videoframe">
      <div ref={holder} style={{ width: "100%", height: "100%" }} />
      {failed && <div className="vid-overlay"><a className="btn" href={DEMO_YOUTUBE_URL} target="_blank" rel="noreferrer">Watch on YouTube ↗</a></div>}
    </div>
  );
});

const DemoPlayer = forwardRef(function DemoPlayer(props, ref) {
  const useYT = DEMO_SOURCE === "youtube" && DEMO_YOUTUBE_ID;
  return (
    <div>
      {useYT ? <YouTubePlayer ref={ref} {...props} /> : <LocalPlayer ref={ref} {...props} />}
      {DEMO_YOUTUBE_URL && !useYT && <p className="small muted" style={{ margin: "10px 2px 0" }}>Prefer YouTube? <a href={DEMO_YOUTUBE_URL} target="_blank" rel="noreferrer">Watch the same demo there ↗</a></p>}
    </div>
  );
});
export default DemoPlayer;
