import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CalendarCheck,
  Heart,
  Link2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { BRAND_NAME, BatchItem } from '../services/portalApi';
import { ResilientThumbnail } from './ResilientThumbnail';

interface BatchCardProps {
  batch: BatchItem;
  isSaved: boolean;
  onToggleBookmark: (batchId: string) => void;
  onSelectBatch: (batch: BatchItem) => void;
}

export const BatchCard: React.FC<BatchCardProps> = ({
  batch,
  isSaved,
  onToggleBookmark,
  onSelectBatch,
}) => {
  return (
    <article className="hd-card group">
      <div>
        <div
          role="button"
          tabIndex={0}
          onClick={() => onSelectBatch(batch)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectBatch(batch);
            }
          }}
          className="hd-card-img"
        >
          <ResilientThumbnail
            src={batch.thumbnail}
            alt={batch.title}
            variant="batch"
            className="h-full w-full"
          />
          <span className="hd-chip hd-chip-free">FREE</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleBookmark(batch.id);
            }}
            aria-label={isSaved ? 'Remove from My Batches' : 'Save to My Batches'}
            className={`hd-heart ${isSaved ? 'on' : ''}`}
          >
            <Heart
              className={`h-4.5 w-4.5 ${isSaved ? 'fill-[#e11d48] text-[#e11d48]' : ''}`}
            />
          </button>
        </div>

        <button
          type="button"
          onClick={() => onSelectBatch(batch)}
          className="hd-card-title"
        >
          {batch.title}
        </button>
      </div>

      <div className="hd-card-foot">
        <div className="hd-card-valid">
          <CalendarCheck className="h-4 w-4 shrink-0 text-[#3338c9]" />
          <span>Free Access · {BRAND_NAME}</span>
        </div>

        <button
          type="button"
          onClick={() => onSelectBatch(batch)}
          className="hd-view"
        >
          View
        </button>
      </div>
    </article>
  );
};

interface BatchesCatalogViewProps {
  batches: BatchItem[];
  loading: boolean;
  error: string | null;
  needsAccountLink: boolean;
  activeTab: 'all' | 'saved';
  onTabChange: (tab: 'all' | 'saved') => void;
  bookmarkedIds: string[];
  onToggleBookmark: (batchId: string) => void;
  onSelectBatch: (batch: BatchItem) => void;
  onRetry: () => void;
  onOpenAccountSheet: () => void;
}

export const BatchesCatalogView: React.FC<BatchesCatalogViewProps> = ({
  batches,
  loading,
  error,
  needsAccountLink,
  activeTab,
  onTabChange,
  bookmarkedIds,
  onToggleBookmark,
  onSelectBatch,
  onRetry,
  onOpenAccountSheet,
}) => {
  const [query, setQuery] = useState('');

  const savedSet = useMemo(() => new Set(bookmarkedIds), [bookmarkedIds]);

  const visibleBatches = useMemo(() => {
    const base =
      activeTab === 'saved'
        ? batches.filter((b) => savedSet.has(b.id))
        : batches;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((b) => b.title.toLowerCase().includes(q));
  }, [batches, activeTab, savedSet, query]);

  const savedCount = useMemo(
    () => batches.filter((b) => savedSet.has(b.id)).length,
    [batches, savedSet]
  );

  return (
    <div className="hd-page">
      {/* Search Bar */}
      <div className="hd-search">
        <Search className="h-4.5 w-4.5 shrink-0" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search batches..."
          aria-label="Search batches"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="grid h-8 w-8 place-items-center rounded-full text-[#7b7b88] hover:bg-[#f0eef6]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* All / My Batches Filter Tabs */}
      <div className="hd-tabs hd-tabs2">
        <button
          type="button"
          onClick={() => onTabChange('all')}
          className={activeTab === 'all' ? 'on' : ''}
        >
          All Batches ({batches.length})
        </button>
        <button
          type="button"
          onClick={() => onTabChange('saved')}
          className={activeTab === 'saved' ? 'on' : ''}
        >
          My Batches ({savedCount})
        </button>
      </div>

      {/* Loading Shimmer */}
      {loading && (
        <div className="hd-cards">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="hd-card">
              <div className="hd-skel aspect-video w-full" />
              <div className="mt-3 space-y-2.5 px-1 pb-1">
                <div className="hd-skel h-4 w-4/5" />
                <div className="hd-skel h-10 w-full" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Account Link / Error State */}
      {!loading && error && (
        <div className="hd-empty">
          {needsAccountLink ? (
            <Link2 className="h-9 w-9 text-[#3338c9]" />
          ) : (
            <AlertCircle className="h-9 w-9 text-rose-500" />
          )}
          <div className="max-w-md space-y-1">
            <h2 className="font-display text-base font-bold text-[#1f1f2b]">
              {needsAccountLink ? 'Connect Upstream Batch Access' : 'Unable to Load Batches'}
            </h2>
            <p className="text-xs leading-relaxed text-[#6e6e7c] sm:text-sm">{error}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {needsAccountLink && (
              <button
                type="button"
                onClick={onOpenAccountSheet}
                className="hd-btn"
              >
                <Link2 className="h-4 w-4" />
                <span>Connect RWA Account</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRetry}
              className={needsAccountLink ? 'hd-view hd-ghost min-h-[44px] px-5' : 'hd-btn'}
            >
              <RefreshCw className="h-4 w-4" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && visibleBatches.length === 0 && (
        <div className="hd-empty">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-[#ecebff] text-[#3338c9]">
            <BookOpen className="h-6 w-6" />
          </div>
          <div className="max-w-sm space-y-1">
            <h2 className="font-display text-base font-bold text-[#1f1f2b]">
              {activeTab === 'saved' && !query
                ? 'No Saved Batches Yet'
                : 'No Matching Batches Found'}
            </h2>
            <p className="text-xs text-[#7b7b88] sm:text-sm">
              {activeTab === 'saved' && !query
                ? 'Tap the heart button on any batch card to save it under My Batches.'
                : 'Try another search term or clear your search filter.'}
            </p>
          </div>
          {activeTab === 'saved' && !query && (
            <button
              type="button"
              onClick={() => onTabChange('all')}
              className="hd-btn"
            >
              Browse All Batches
            </button>
          )}
        </div>
      )}

      {/* Batch Grid (Show All Batches) */}
      {!loading && !error && visibleBatches.length > 0 && (
        <div className="hd-cards">
          {visibleBatches.map((batch) => (
            <BatchCard
              key={batch.id}
              batch={batch}
              isSaved={savedSet.has(batch.id)}
              onToggleBookmark={onToggleBookmark}
              onSelectBatch={onSelectBatch}
            />
          ))}
        </div>
      )}
    </div>
  );
};
