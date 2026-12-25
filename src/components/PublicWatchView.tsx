import React, { useEffect, useState } from 'react';
import { BadgeCheck, Eye, Loader2, MonitorPlay, Radio, ArrowLeft } from 'lucide-react';
import { toFriendlyMessage } from '../lib/friendlyMessage';

interface PublicWatchData {
  link: {
    token: string;
    title: string;
    description: string;
    resolution: string;
    fps: number;
    views: number;
    createdAt: string;
  };
  creator: {
    displayName: string;
    username: string;
    emoji: string;
    avatarUrl: string | null;
    emailVerified: boolean;
  } | null;
}

export const PublicWatchView: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<PublicWatchData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/public/watch/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || 'Viewer link unavailable.');
        setData(body as PublicWatchData);
      })
      .catch((err) => {
        setError(toFriendlyMessage(err, 'Unable to load viewer link right now.'));
      })
      .finally(() => setLoading(false));
  }, [token]);

  return (
    <div className="min-h-screen bg-[#050B16] text-[#E6EBF5] flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-3xl space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <MonitorPlay className="h-5 w-5 text-blue-400" />
            <span className="font-display font-semibold text-white">Exclusive Mirror Pro</span>
          </div>
          <a
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Open App
          </a>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#081322] overflow-hidden">
          {loading ? (
            <div className="p-16 flex items-center justify-center gap-2 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
              Loading stream info…
            </div>
          ) : error || !data ? (
            <div className="p-12 text-center space-y-2">
              <p className="text-base font-semibold text-white">Stream Link Unavailable</p>
              <p className="text-xs text-slate-400">{error || 'This link may have been revoked.'}</p>
            </div>
          ) : (
            <>
              <div className="aspect-video w-full bg-[#040914] flex flex-col items-center justify-center p-8 text-center border-b border-white/[0.06]">
                <div className="h-14 w-14 rounded-2xl bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400 mb-4">
                  <Radio className="h-7 w-7" />
                </div>
                <h1 className="font-display text-xl font-semibold text-white">{data.link.title}</h1>
                <p className="mt-2 max-w-md text-xs text-slate-400 leading-relaxed">
                  {data.link.description ||
                    'Shared read-only broadcast card from Exclusive Mirror Pro Live Studio. Live RTMP video streams directly to the creator’s linked platforms (YouTube, Twitch, Facebook, or TikTok).'}
                </p>
                <div className="mt-5 flex items-center gap-4 font-mono text-xs tabular-nums text-slate-300">
                  <span>{data.link.resolution.toUpperCase()}</span>
                  <span className="text-slate-600">·</span>
                  <span>{data.link.fps} FPS target</span>
                  <span className="text-slate-600">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5 text-blue-400" />
                    {data.link.views} views
                  </span>
                </div>
              </div>

              {data.creator && (
                <div className="p-5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    {data.creator.avatarUrl ? (
                      <img
                        src={data.creator.avatarUrl}
                        alt={data.creator.displayName}
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 rounded-full object-cover border border-white/10"
                      />
                    ) : (
                      <div className="h-10 w-10 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center text-lg">
                        {data.creator.emoji}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-semibold text-white truncate">
                          {data.creator.displayName}
                        </p>
                        {data.creator.emailVerified && (
                          <BadgeCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-slate-400">@{data.creator.username}</p>
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    Shared {new Date(data.link.createdAt).toLocaleDateString()}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
