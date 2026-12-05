import React, { useLayoutEffect, useRef } from 'react';

interface AutoGrowTextareaProps
  extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'rows'> {
  minRows?: number;
  maxHeightPx?: number;
}

export const AutoGrowTextarea: React.FC<AutoGrowTextareaProps> = ({
  minRows = 1,
  maxHeightPx,
  value,
  className = '',
  style,
  onChange,
  ...rest
}) => {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = el.scrollHeight;
    if (maxHeightPx && nextHeight > maxHeightPx) {
      el.style.height = `${maxHeightPx}px`;
      el.style.overflowY = 'auto';
    } else {
      el.style.height = `${nextHeight}px`;
      el.style.overflowY = 'hidden';
    }
  }, [value, maxHeightPx]);

  return (
    <textarea
      ref={ref}
      rows={minRows}
      value={value}
      onChange={onChange}
      style={style}
      className={`resize-none ${className}`}
      {...rest}
    />
  );
};
