import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ActiveUploadItem, TransferFileRecord } from '../types';
import { formatBytes } from '../lib/capabilities';

interface TransferViewProps {
  files: TransferFileRecord[];
  activeUploads: ActiveUploadItem[];
  activeAdbSerial: string | null;
  onUploadFiles: (files: FileList | File[], direction: 'pc-to-android' | 'android-to-pc', pushAdb: boolean) => void;
  onCancelUpload: (id: string) => void;
  onRetryUpload: (item: ActiveUploadItem) => void;
  onDeleteFile: (id: string) => void;
  onRefresh: () => void;
}

type FilterCategory = 'all' | 'image' | 'video' | 'document' | 'apk';

export const TransferView: React.FC<TransferViewProps> = ({
  files,
  activeUploads,
  activeAdbSerial,
  onUploadFiles,
  onCancelUpload,
  onRetryUpload,
  onDeleteFile,
  onRefresh,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [direction, setDirection] = useState<'pc-to-android' | 'android-to-pc'>('pc-to-android');
  const [pushViaAdb, setPushViaAdb] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [category, setCategory] = useState<FilterCategory>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files.filter((f) => {
      if (category !== 'all' && f.category !== category) return false;
      if (q && !f.originalName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [files, category, search]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) {
      onUploadFiles(e.dataTransfer.files, direction, Boolean(pushViaAdb && activeAdbSerial));
    }
  };

  const renderCategoryIcon = (cat: TransferFileRecord['category']) => {
    switch (cat) {
      case 'image':
        return <ImageIcon className="h-4 w-4 text-[#38BDF8]" />;
      case 'video':
        return <Film className="h-4 w-4 text-[#5EEAD4]" />;
      case 'apk':
        return <Package className="h-4 w-4 text-[#4ADE80]" />;
      default:
        return <FileText className="h-4 w-4 text-[#94A3B8]" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* Dropzone & Direction Controls */}
      <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 rounded-lg bg-[#060F1E] p-1 panel-border">
            <button
              type="button"
              onClick={() => setDirection('pc-to-android')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                direction === 'pc-to-android'
                  ? 'bg-[#0EA5E9] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
              PC to Android
            </button>
            <button
              type="button"
              onClick={() => setDirection('android-to-pc')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                direction === 'android-to-pc'
                  ? 'bg-[#0EA5E9] text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              <ArrowDownLeft className="h-3.5 w-3.5" />
              Android to PC
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer">
            <input
              type="checkbox"
              checked={pushViaAdb && Boolean(activeAdbSerial)}
              disabled={!activeAdbSerial}
              onChange={(e) => setPushViaAdb(e.target.checked)}
              className="h-4 w-4 rounded accent-[#0EA5E9] disabled:opacity-40"
            />
            {activeAdbSerial
              ? `Push directly to /sdcard/Download (${activeAdbSerial})`
              : 'Auto-push via ADB (connect device to enable)'}
          </label>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center cursor-pointer transition-colors ${
            dragOver
              ? 'border-[#0EA5E9] bg-[#101A2E]'
              : 'border-white/20 bg-[#060F1E] hover:border-white/35'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                onUploadFiles(e.target.files, direction, Boolean(pushViaAdb && activeAdbSerial));
                e.target.value = '';
              }
            }}
          />
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-[#0D1D34] text-[#38BDF8]">
            <Upload className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-white">
            Drop images, videos, documents, or APKs here
          </p>
          <p className="mt-1 text-xs text-[#64748B]">
            Click to browse · Verified with SHA-256 checksum on host storage (max 100 MB per file)
          </p>
        </div>

        {/* Active Transfer Queue */}
        {activeUploads.length > 0 && (
          <div className="space-y-2.5 pt-2">
            <h3 className="text-xs font-medium text-[#94A3B8]">Transfer Queue</h3>
            {activeUploads.map((item) => (
              <div
                key={item.id}
                className="rounded-lg bg-[#0D1D34] p-3.5 panel-border space-y-2"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{item.name}</p>
                    <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {formatBytes(item.size)} · {item.progress}%
                      {item.status === 'uploading' && item.speedMbps > 0
                        ? ` · ${item.speedMbps.toFixed(1)} MB/s`
                        : ''}
                      {item.status === 'cancelled' ? ' · Cancelled' : ''}
                      {item.status === 'error' ? ` · ${item.error || 'Failed'}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.status === 'uploading' && (
                      <button
                        type="button"
                        onClick={() => onCancelUpload(item.id)}
                        className="rounded-md p-1.5 text-[#94A3B8] hover:text-[#F87171]"
                        title="Cancel transfer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {(item.status === 'cancelled' || item.status === 'error') && (
                      <button
                        type="button"
                        onClick={() => onRetryUpload(item)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#1B2438] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#263452]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Retry
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#060F1E]">
                  <div
                    style={{ width: `${item.progress}%` }}
                    className={`h-full transition-transform duration-100 ${
                      item.status === 'error'
                        ? 'bg-[#DC2626]'
                        : item.status === 'cancelled'
                          ? 'bg-[#64748B]'
                          : 'bg-[#0EA5E9]'
                    }`}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Stored Files Table */}
      <div className="rounded-xl bg-[#081322] p-6 panel-border space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#060F1E] p-1 panel-border">
            {([
              ['all', 'All'],
              ['image', 'Images'],
              ['video', 'Videos'],
              ['document', 'Documents'],
              ['apk', 'APKs'],
            ] as Array<[FilterCategory, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCategory(id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  category === id
                    ? 'bg-[#1D273B] text-white'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search files..."
                className="rounded-lg bg-[#060F1E] pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#475569] panel-border focus:border-[#0EA5E9] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg bg-[#0D1D34] p-2 text-[#94A3B8] panel-border hover:text-white"
              title="Refresh file list"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg bg-[#060F1E] p-10 text-center panel-border">
            <p className="text-sm font-medium text-[#E2E8F0]">No staged files match</p>
            <p className="mt-1 text-xs text-[#64748B]">
              Upload a file above to stage it for download or ADB transfer to your Android device.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] font-medium text-[#64748B]">
                  <th className="py-2.5 pr-4">File Name</th>
                  <th className="py-2.5 pr-4">Direction</th>
                  <th className="py-2.5 pr-4 text-right">Size</th>
                  <th className="py-2.5 pr-4">SHA-256</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6 text-xs">
                {filtered.map((file) => (
                  <tr key={file.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2.5 min-w-[180px]">
                        {renderCategoryIcon(file.category)}
                        <span className="font-medium text-white truncate max-w-[260px]">
                          {file.originalName}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-[#94A3B8] whitespace-nowrap">
                      {file.direction === 'pc-to-android' ? 'PC → Android' : 'Android → PC'}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#E2E8F0] whitespace-nowrap">
                      {formatBytes(file.size)}
                    </td>
                    <td className="py-3 pr-4 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {file.sha256.slice(0, 12)}…
                    </td>
                    <td className="py-3 pr-4 whitespace-nowrap text-[#94A3B8]">
                      {file.adbPushed ? 'Pushed via ADB' : 'Staged on host'}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <a
                          href={`/api/transfers/${encodeURIComponent(file.id)}/download`}
                          className="rounded-md bg-[#112540] p-1.5 text-[#E2E8F0] hover:bg-[#1E2940]"
                          title="Download file"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => onDeleteFile(file.id)}
                          className="rounded-md p-1.5 text-[#94A3B8] hover:text-[#F87171]"
                          title="Delete file"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
