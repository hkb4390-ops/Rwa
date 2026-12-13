import React, { useEffect, useState } from 'react';
import { BookOpen, FileText, Folder, PlayCircle, Radio } from 'lucide-react';
import { DEFAULT_THUMBNAIL_URL } from '../config/defaultThumbnail';

interface ResilientThumbnailProps {
  src?: string;
  alt: string;
  variant?: 'batch' | 'folder' | 'video' | 'pdf' | 'live';
  compact?: boolean;
  className?: string;
  imgClassName?: string;
}

function getNormalizedDefaultThumbnail(): string {
  const raw = (DEFAULT_THUMBNAIL_URL || '').trim();
  if (!raw) return '';
  if (raw.startsWith('/') || raw.startsWith('http://') || raw.startsWith('https://')) {
    return raw;
  }
  return `/${raw}`;
}

export const ResilientThumbnail: React.FC<ResilientThumbnailProps> = ({
  src,
  alt,
  variant = 'batch',
  compact = false,
  className = '',
  imgClassName = '',
}) => {
  const [primaryFailed, setPrimaryFailed] = useState(false);
  const [defaultFailed, setDefaultFailed] = useState(false);

  const defaultThumb = getNormalizedDefaultThumbnail();
  const useConfiguredDefault =
    Boolean(defaultThumb) &&
    !defaultFailed &&
    (variant === 'batch' || variant === 'video' || variant === 'live');

  useEffect(() => {
    setPrimaryFailed(false);
  }, [src]);

  useEffect(() => {
    setDefaultFailed(false);
  }, [defaultThumb]);

  const activeSrc =
    src && !primaryFailed ? src : useConfiguredDefault ? defaultThumb : '';
  const isDefaultActive = (!src || primaryFailed) && useConfiguredDefault;
  const showIconFallback = !activeSrc;

  const isExternalUrl =
    activeSrc.startsWith('http://') || activeSrc.startsWith('https://');

  const renderIcon = () => {
    switch (variant) {
      case 'folder':
        return (
          <Folder
            className={compact ? 'h-5 w-5 text-[#8446d6]' : 'h-6 w-6 text-[#8446d6]'}
          />
        );
      case 'video':
        return <PlayCircle className="h-7 w-7 text-[#3338c9]" />;
      case 'pdf':
        return <FileText className="h-6 w-6 text-amber-600" />;
      case 'live':
        return <Radio className="h-6 w-6 text-rose-600" />;
      default:
        return <BookOpen className="h-6 w-6 text-[#3338c9]" />;
    }
  };

  return (
    <div className={`relative overflow-hidden bg-[#ebe9f5] ${className}`}>
      {!showIconFallback ? (
        <img
          src={activeSrc}
          alt={alt}
          loading="lazy"
          referrerPolicy={isExternalUrl ? 'no-referrer' : 'strict-origin-when-cross-origin'}
          onError={() => {
            if (isDefaultActive) {
              setDefaultFailed(true);
            } else {
              setPrimaryFailed(true);
            }
          }}
          className={`h-full w-full object-cover ${imgClassName}`}
        />
      ) : compact ? (
        <div className="flex h-full w-full items-center justify-center bg-[#f2e9ff]">
          {renderIcon()}
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[#ecebff] via-[#f8fafc] to-[#f2e9ff] p-3 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#3338c9]/15 bg-white shadow-xs">
            {renderIcon()}
          </div>
          <span className="line-clamp-1 max-w-[90%] text-[11px] font-medium text-[#6e6e7c]">
            {alt}
          </span>
        </div>
      )}
    </div>
  );
};
