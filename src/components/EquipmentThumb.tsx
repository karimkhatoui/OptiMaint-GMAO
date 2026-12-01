import { Wrench } from 'lucide-react';
import { useState } from 'react';

interface EquipmentThumbProps {
  src: string | null | undefined;
  alt: string;
  code: string;
  className?: string;
}

export function EquipmentThumb({ src, alt, code, className = 'w-full h-40' }: EquipmentThumbProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${className} bg-slate-100 border border-slate-200 flex flex-col items-center justify-center gap-2 text-slate-500 select-none`}
      >
        <Wrench className="w-6 h-6 text-slate-400" strokeWidth={1.5} />
        <span className="font-mono text-xs tracking-tight text-slate-600">{code}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} object-cover bg-slate-100`}
    />
  );
}
