import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';

interface AuthorizedImageProps {
  src: string | null | undefined;
  alt: string;
  token: string | null;
  isDemo?: boolean;
  className?: string;
}

export const AuthorizedImage: React.FC<AuthorizedImageProps> = ({
  src,
  alt,
  token,
  isDemo = false,
  className = '',
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setFailed(false);

    if (!src) {
      setResolvedUrl(null);
      return;
    }

    // Demo assets & static public assets load directly
    if (isDemo || src.startsWith('/src/assets/') || src.startsWith('data:')) {
      setResolvedUrl(src);
      return;
    }

    if (!token) {
      setFailed(true);
      return;
    }

    fetch(src, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error('Image fetch failed');
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedUrl(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, token, isDemo]);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#090E1A] border border-slate-800/80 text-slate-500 text-xs p-6 ${className}`}
      >
        <ImageOff className="w-5 h-5 mb-2 text-slate-600" />
        <span>Screenshot unavailable</span>
      </div>
    );
  }

  if (!resolvedUrl) {
    return (
      <div className={`animate-pulse bg-slate-900/70 border border-slate-800/80 ${className}`} />
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
